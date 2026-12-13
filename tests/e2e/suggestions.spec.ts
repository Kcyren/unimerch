import { expect, test, type Page } from "@playwright/test"
import { needs, placeWalkInOrder, runId, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * scripts/83: a store reports a review and the Verification Admin hides, restores or keeps it; one
 * "Rate it" reminder after pick-up; what came back with a refund (damaged isn't restocked); the BAO
 * refund report; the store's "To do today" box.
 */
test.setTimeout(4 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
const setStatus = async (id: string, ...statuses: string[]) => {
  for (const status of statuses) await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status }) })
}

test.beforeEach(async () => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const ok = await db("review_reports?select=id&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/83_moderation_reminders_report.sql on the test database")
})

/** A completed order with a review written straight into the database */
async function reviewedOrder(buyer: Page, comment: string) {
  const id = await placeWalkInOrder(buyer)
  await setStatus(id, "paid", "ready_for_pickup", "completed")
  const o = (await db(`orders?id=eq.${id}&select=buyer_id,seller_id`))[0]
  const [review] = await db("product_reviews", { method: "POST", body: JSON.stringify({
    order_id: id, product_id: process.env.TEST_PRODUCT_ID, seller_id: o.seller_id, buyer_id: o.buyer_id, rating: 1, comment,
  }) })
  return { id, review }
}

async function report(seller: Page, comment: string) {
  await seller.goto("/seller/reviews")
  const card = seller.getByRole("listitem").filter({ hasText: comment })
  await card.getByRole("button", { name: /^report$/i }).click()
  const dialog = seller.getByRole("dialog", { name: "Report this review" })
  await dialog.getByRole("radio", { name: /personal information/i }).click()
  await dialog.getByRole("button", { name: /send report/i }).click()
  await expect(card).toContainText(/reported · waiting for admin/i, { timeout: 15_000 })
}

test("a store reports a review; the admin hides it (gone from the product page), then restores it", async ({ browser }) => {
  needs("TEST_ADMIN_EMAIL")
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const words = `Call me at 0917 ${runId()}`
  const { review } = await reviewedOrder(buyer, words)
  try {
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await report(seller, words)

    const admin = await browser.newPage()
    await signIn(admin, "ADMIN")
    await admin.goto("/admin/review-reports")
    const item = admin.getByRole("listitem").filter({ hasText: words })
    await expect(item).toContainText(/shares personal information/i, { timeout: 15_000 })
    await item.getByRole("textbox", { name: "Note" }).fill("Has a phone number")
    await item.getByRole("button", { name: /hide review/i }).click()
    await expect.poll(async () => (await db(`product_reviews?id=eq.${review.id}&select=hidden_at`))[0].hidden_at, { timeout: 15_000 }).not.toBeNull()

    await buyer.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
    await expect(buyer.getByText(words)).toHaveCount(0)
    const notes = await db(`notifications?user_id=eq.${review.buyer_id}&title=eq.Your%20review%20was%20hidden&select=body&order=created_at.desc&limit=1`)
    expect(notes[0]?.body ?? "").toMatch(/personal information/i)
    await seller.goto("/seller/reviews")
    await expect(seller.getByRole("listitem").filter({ hasText: words })).toContainText(/hidden by admin/i, { timeout: 15_000 })

    await admin.goto("/admin/review-reports?tab=hidden")
    await admin.getByRole("listitem").filter({ hasText: words }).getByRole("button", { name: /^restore$/i }).click()
    await expect.poll(async () => (await db(`product_reviews?id=eq.${review.id}&select=hidden_at`))[0].hidden_at, { timeout: 15_000 }).toBeNull()
    await buyer.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
    await expect(buyer.getByText(words)).toBeVisible({ timeout: 15_000 })
  } finally {
    await db(`product_reviews?id=eq.${review.id}`, { method: "DELETE" }).catch(() => {})
  }
})

test("Keep closes the report and the review stays up", async ({ browser }) => {
  needs("TEST_ADMIN_EMAIL")
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const words = `Too thin for the price ${runId()}`
  const { review } = await reviewedOrder(buyer, words)
  try {
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await report(seller, words)
    const admin = await browser.newPage()
    await signIn(admin, "ADMIN")
    await admin.goto("/admin/review-reports")
    await admin.getByRole("listitem").filter({ hasText: words }).getByRole("button", { name: /^keep$/i }).click()
    await expect.poll(async () => (await db(`review_reports?review_id=eq.${review.id}&select=status`))[0].status, { timeout: 15_000 }).toBe("kept")
    expect((await db(`product_reviews?id=eq.${review.id}&select=hidden_at`))[0].hidden_at).toBeNull()
  } finally {
    await db(`product_reviews?id=eq.${review.id}`, { method: "DELETE" }).catch(() => {})
  }
})

test("a damaged return isn't restocked; it shows on Refunds given and in BAO's refund report", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await placeWalkInOrder(buyer)
  await setStatus(id, "paid", "ready_for_pickup", "completed")
  const code = id.slice(0, 8).toUpperCase()
  const product = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=stock,seller_id`))[0]

  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  await seller.goto("/seller/orders")
  await seller.getByRole("button", { name: /transaction history/i }).click()
  await seller.getByPlaceholder(/find an order/i).fill(id.slice(0, 8))
  await seller.getByRole("button", { name: /^refund$/i }).first().click()
  const dialog = seller.getByRole("dialog", { name: "Refund" })
  await dialog.getByRole("radio", { name: /^damaged/i }).check()
  await dialog.getByRole("button", { name: "Defective" }).click()
  await dialog.getByRole("button", { name: /record refund/i }).click()
  await expect.poll(async () => (await db(`order_refunds?order_id=eq.${id}&select=return_condition`))[0]?.return_condition, { timeout: 20_000 }).toBe("damaged")
  expect((await db(`order_refunds?order_id=eq.${id}&select=restocked`))[0].restocked).toBe(false)
  expect((await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=stock`))[0].stock).toBe(product.stock)

  await seller.goto("/seller/refunds")
  await seller.getByRole("tab", { name: /refunds given/i }).click()
  await expect(seller.getByRole("listitem").filter({ hasText: `Order #${code}` }).first()).toContainText(/came back damaged/i)

  needs("TEST_BAO_EMAIL")
  const shop = (await db(`seller_profiles?id=eq.${product.seller_id}&select=org_name`))[0].org_name as string
  const bao = await browser.newPage()
  await signIn(bao, "BAO")
  await bao.goto("/bao/reports")
  const panel = bao.getByRole("region", { name: "Refunds by store" })
  await panel.getByRole("combobox", { name: "Store" }).selectOption({ label: shop })
  await expect(panel.getByRole("cell", { name: shop }).first()).toBeVisible({ timeout: 20_000 })
})

test("one 'Rate it' reminder after pick-up, never twice", async ({ page }) => {
  await signIn(page, "BUYER")
  const id = await placeWalkInOrder(page)
  await setStatus(id, "paid", "ready_for_pickup", "completed")
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ picked_up_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), rating_reminded_at: null }) })
  const href = `/marketplace/orders/${id}#rate`
  await page.goto("/marketplace/orders")
  await expect.poll(async () => (await db(`notifications?href=eq.${encodeURIComponent(href)}&select=id`)).length, { timeout: 15_000 }).toBe(1)
  await page.reload()
  await page.waitForLoadState("networkidle")
  expect((await db(`notifications?href=eq.${encodeURIComponent(href)}&select=id`)).length).toBe(1)
})

test("the store dashboard's To do today opens the page where each thing is done", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller")
  const box = page.getByRole("region", { name: "To do today" })
  await expect(box).toBeVisible({ timeout: 15_000 })
  await box.getByRole("link", { name: /refund requests/i }).click()
  await expect(page).toHaveURL(/\/seller\/refunds/)
  await page.goto("/seller")
  await page.getByRole("region", { name: "To do today" }).getByRole("link", { name: /reviews to reply to/i }).click()
  await expect(page).toHaveURL(/\/seller\/reviews/)
})
