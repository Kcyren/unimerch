import { expect, test, type Page } from "@playwright/test"
import { needs, placeWalkInOrder, runId, signIn, testPhoto } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * scripts/82: rating a picked-up order makes it final (Request refund goes away); a waiting refund
 * request puts rating on hold; review photos; the store replies on its Reviews page and the reply shows
 * on the product page; declined requests keep their note on the Refunds page; product status tabs;
 * BAO narrows Approvals and Browse to a campus or store.
 */
test.setTimeout(4 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
const completed = async (id: string) => {
  for (const status of ["paid", "ready_for_pickup", "completed"]) await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status }) })
}
const storeOf = async () => (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id,name`))[0] as { seller_id: string; name: string }

test.beforeEach(async () => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const ok = await db("product_reviews?select=seller_reply&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/82_reviews_refund_rules.sql on the test database")
})

async function newCompletedOrder(buyer: Page) {
  const id = await placeWalkInOrder(buyer)
  await completed(id)
  return id
}

test("rating with a photo closes refunds; the store replies and the reply shows on the product page", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await newCompletedOrder(buyer)
  const { name } = await storeOf()
  const words = `Great quality ${runId()}`
  try {
    await buyer.goto(`/marketplace/orders/${id}`)
    await expect(buyer.getByRole("button", { name: /^request refund/i })).toBeVisible({ timeout: 15_000 })
    await buyer.getByText("Rate items", { exact: true }).click()
    const form = buyer.locator("form").filter({ hasText: `Rate ${name}` })
    await form.getByRole("button", { name: /^5 stars/i }).click()
    await form.getByRole("textbox", { name: /review comment/i }).fill(words)
    await form.locator('input[type="file"]').setInputFiles(testPhoto("review.png"))
    await expect(form.getByRole("img", { name: "Photo 1" })).toBeVisible()
    await form.getByRole("button", { name: /submit review/i }).click()
    await expect(buyer.getByText("Your review")).toBeVisible({ timeout: 15_000 })

    // Rated: the order is final
    await expect(buyer.getByRole("button", { name: /^request refund/i })).toHaveCount(0, { timeout: 15_000 })
    await expect(buyer.getByText(/refunds are closed/i)).toBeVisible()
    const [review] = await db(`product_reviews?order_id=eq.${id}&select=id,images`)
    expect(review.images.length).toBe(1)

    // The orders list shows the stars instead of Rate
    await buyer.goto("/marketplace/orders?tab=completed")
    await expect(buyer.getByText(/rated 5/i).first()).toBeVisible()

    // The store answers on its Reviews page
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await seller.goto("/seller/reviews")
    const card = seller.getByRole("listitem").filter({ hasText: words })
    await expect(card).toContainText(/needs reply/i, { timeout: 20_000 })
    await expect(card.getByRole("button", { name: /view photo 1/i })).toBeVisible()
    await card.getByRole("button", { name: /^reply$/i }).click()
    await card.getByRole("textbox", { name: "Your reply" }).fill("Salamat! Enjoy it.")
    await card.getByRole("button", { name: /post reply/i }).click()
    await expect(card.getByText("Salamat! Enjoy it.")).toBeVisible({ timeout: 15_000 })
    await expect(card).not.toContainText(/needs reply/i)

    // Buyers see the photo and the reply under the review
    await buyer.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
    const shown = buyer.getByRole("listitem").filter({ hasText: words })
    await expect(shown.getByText(/^reply from/i)).toBeVisible({ timeout: 15_000 })
    await expect(shown.getByText("Salamat! Enjoy it.")).toBeVisible()
    await expect(shown.getByRole("button", { name: /view photo 1/i })).toBeVisible()
    const notes = await db(`notifications?title=ilike.*replied to your review*&order=created_at.desc&limit=1&select=title`)
    expect(notes.length).toBe(1)
  } finally {
    await db(`product_reviews?order_id=eq.${id}`, { method: "DELETE" }).catch(() => {})
  }
})

test("while a refund request waits, rating waits; a declined request keeps the store's note", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await newCompletedOrder(buyer)
  const code = id.slice(0, 8).toUpperCase()

  await buyer.goto(`/marketplace/orders/${id}`)
  await buyer.getByRole("button", { name: /^request refund/i }).click()
  const ask = buyer.getByRole("dialog", { name: /request a refund/i })
  await ask.getByRole("radio", { name: "Wrong size" }).click()
  await ask.getByRole("button", { name: /send request/i }).click()
  await expect(buyer.getByRole("button", { name: /^request refund/i })).toContainText(/waiting/i, { timeout: 15_000 })
  await buyer.reload()
  await expect(buyer.getByText(/you can rate this item after the shop answers/i).first()).toBeVisible({ timeout: 15_000 })

  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  await seller.goto("/seller/refunds")
  const row = seller.getByRole("listitem").filter({ hasText: `Order #${code}` })
  await expect(row).toContainText(/waiting for you/i, { timeout: 20_000 })
  await row.getByRole("button", { name: /^decline$/i }).click()
  await row.getByRole("textbox", { name: "Note to buyer" }).fill("Size chart was on the listing; we can exchange instead.")
  await row.getByRole("button", { name: /send & decline/i }).click()
  await seller.getByRole("tab", { name: /^declined/i }).click()
  await expect(seller.getByRole("listitem").filter({ hasText: `Order #${code}` })).toContainText(/we can exchange instead/i, { timeout: 15_000 })

  // Answered: the buyer can rate now
  await buyer.reload()
  await expect(buyer.locator("form").filter({ hasText: /^rate /i }).first()).toBeVisible({ timeout: 15_000 })
})

test("store order cards: Cancel order without a menu, Refund only after pick-up; history filters by result", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await placeWalkInOrder(buyer)
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) })
  const number = id.slice(0, 8)

  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  await seller.goto("/seller/orders")
  await seller.getByPlaceholder(/find an order/i).fill(number)
  const card = seller.locator("div.rounded-2xl").filter({ hasText: `#${number}` }).filter({ has: seller.getByRole("button", { name: /^cancel order$/i }) }).last()
  await expect(card).toBeVisible({ timeout: 15_000 })
  await expect(card.getByRole("button", { name: /^more$/i })).toHaveCount(0)
  // Not picked up yet: no refund (scripts/89); the database refuses one too
  await expect(card.getByRole("button", { name: /^refund$/i })).toHaveCount(0)
  const refused = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/order_refunds`, { method: "POST",
    headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ order_id: id, store_id: (await db(`orders?id=eq.${id}&select=seller_id`))[0].seller_id, amount: 1, reason: "test", method: "cash" }) })
  expect(refused.ok).toBe(false)
  expect(await refused.text()).toMatch(/after pick-up/i)

  // Cancelled orders are under History → Cancelled, not Refunded
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) })
  await seller.reload()
  await seller.getByRole("button", { name: /transaction history/i }).click()
  await seller.getByPlaceholder(/find an order/i).fill(number)
  await seller.getByRole("button", { name: "Cancelled", exact: true }).click()
  await expect(seller.getByText(`#${number}`).first()).toBeVisible({ timeout: 15_000 })
  await seller.getByRole("button", { name: "Refunded", exact: true }).click()
  await expect(seller.getByText(`#${number}`)).toHaveCount(0)
})

test("product status tabs: a draft and an ended sale each show under their own tab", async ({ page }) => {
  const { seller_id } = await storeOf()
  const tag = runId()
  const [draft] = await db("products", { method: "POST", body: JSON.stringify({
    seller_id, name: `E2E draft ${tag}`, category: "Merch & Souvenirs", price: 100, stock: 0, status: "draft", image_url: "/placeholder.jpg", images: ["/placeholder.jpg"],
  }) })
  const [ended] = await db("products", { method: "POST", body: JSON.stringify({
    seller_id, name: `E2E ended ${tag}`, category: "Merch & Souvenirs", price: 100, stock: 0, status: "approved", image_url: "/placeholder.jpg", images: ["/placeholder.jpg"],
    sell_until: new Date(Date.now() - 86_400_000).toISOString(),
  }) })
  try {
    await signIn(page, "SELLER")
    await page.goto("/seller/products")
    const tabs = page.getByRole("navigation", { name: "Views" })
    await tabs.getByRole("link", { name: /^draft \(/i }).click()
    await expect(page.getByText(`E2E draft ${tag}`)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(`E2E ended ${tag}`)).toHaveCount(0)
    await tabs.getByRole("link", { name: /^sale ended \(/i }).click()
    await expect(page.getByText(`E2E ended ${tag}`)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(`E2E draft ${tag}`)).toHaveCount(0)
    await tabs.getByRole("link", { name: /^live \(/i }).click()
    await expect(page.getByText(`E2E ended ${tag}`)).toHaveCount(0)
  } finally {
    await db(`products?id=in.(${draft.id},${ended.id})`, { method: "DELETE" }).catch(() => {})
  }
})

test("BAO narrows Approvals and Browse to one store", async ({ page }) => {
  needs("TEST_BAO_EMAIL")
  const { seller_id } = await storeOf()
  const shop = (await db(`seller_profiles?id=eq.${seller_id}&select=org_name,campus`))[0] as { org_name: string; campus: string | null }
  const other = (await db(`seller_profiles?id=neq.${seller_id}&select=id&limit=1`))[0] as { id: string } | undefined
  const tag = runId()
  const [pending] = await db("products", { method: "POST", body: JSON.stringify({
    seller_id, name: `E2E pending ${tag}`, category: "Merch & Souvenirs", price: 100, stock: 1, status: "pending", image_url: "/placeholder.jpg", images: ["/placeholder.jpg"],
  }) })
  try {
    await signIn(page, "BAO")
    await page.goto(`/bao/approvals?store=${seller_id}`)
    await expect(page.getByRole("combobox", { name: "Store" })).toHaveValue(seller_id)
    // The queue (8 a page, oldest first) holds only this store's products, and counts all of them
    const waiting = (await db(`products?seller_id=eq.${seller_id}&status=eq.pending&select=id`)).length
    await expect(page.getByRole("heading", { name: `Pending Review (${waiting})` })).toBeVisible({ timeout: 15_000 })
    const rows = await page.locator("details[data-approval] summary").allInnerTexts()
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((t) => t.includes(`${shop.org_name} ·`))).toBe(true)
    if (other) {
      await page.goto(`/bao/approvals?store=${other.id}`)
      const otherRows = await page.locator("details[data-approval] summary").allInnerTexts()
      expect(otherRows.some((t) => t.includes(`E2E pending ${tag}`))).toBe(false)
    }
    await page.goto(`/bao/browse?store=${seller_id}`)
    await expect(page.getByRole("combobox", { name: "Store" })).toHaveValue(seller_id)
    const names = await page.locator('a[href^="/bao/browse/"]').allInnerTexts()
    expect(names.length).toBeGreaterThan(0)
    expect(names.every((t) => t.includes(shop.org_name))).toBe(true)
  } finally {
    await db(`products?id=eq.${pending.id}`, { method: "DELETE" }).catch(() => {})
  }
})
