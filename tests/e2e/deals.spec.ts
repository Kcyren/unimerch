import { expect, test } from "@playwright/test"
import { needs, runId } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * Hot Deals and Best sellers on the marketplace Home page, the pick-up & penalty rules shown before
 * buying, and an Interest Check's estimated price (scripts/53, 81).
 */
test.setTimeout(3 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}

test.beforeEach(() => needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY"))

test("a running store sale shows in Hot Deals on Home and on the Deals page", async ({ page }) => {
  const product = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=id,name,seller_id`))[0]
  const [sale] = await db("store_sales", { method: "POST", body: JSON.stringify({
    store_id: product.seller_id, name: `E2E deal ${runId()}`, percent_off: 25,
    starts_at: new Date(Date.now() - 3_600_000).toISOString(), ends_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  }) })
  try {
    await db("store_sale_products", { method: "POST", body: JSON.stringify({ sale_id: sale.id, product_id: product.id }) })
    await page.goto("/marketplace")
    const deals = page.getByRole("region", { name: "Hot Deals" })
    await expect(deals.getByText(product.name).first()).toBeVisible({ timeout: 20_000 })
    await expect(deals.getByText("−25%").first()).toBeVisible()
    await deals.getByRole("link", { name: /see all/i }).click()
    await expect(page).toHaveURL(/\/marketplace\/deals/)
    await expect(page.getByText(product.name).first()).toBeVisible()
  } finally {
    await db(`store_sale_products?sale_id=eq.${sale.id}`, { method: "DELETE" }).catch(() => {})
    await db(`store_sales?id=eq.${sale.id}`, { method: "DELETE" }).catch(() => {})
  }
})

test("Best sellers lists products that have sold", async ({ page }) => {
  const sold = await db("products?status=eq.approved&sold_count=gt.0&select=id&limit=1")
  test.skip(sold.length === 0, "No product has sold yet on the test database")
  await page.goto("/marketplace")
  await expect(page.getByRole("region", { name: "Best sellers" })).toBeVisible({ timeout: 20_000 })
})

test("the product page shows the shop's pick-up window and penalty", async ({ page }) => {
  const product = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`))[0]
  const shop = (await db(`seller_profiles?id=eq.${product.seller_id}&select=claim_window_days,preorder_penalty`))[0]
  await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
  await page.getByText("Pick-up & penalty rules").click()
  await expect(page.getByText(`within ${Math.min(7, Math.max(3, shop.claim_window_days ?? 7))} days`).first()).toBeVisible()
  await expect(page.getByText(`₱${Number(shop.preorder_penalty ?? 10).toLocaleString()} penalty`).first()).toBeVisible()
})

test("an Interest Check shows its estimated price range and the note, never a Buy button", async ({ page }) => {
  const ok = await db("products?select=est_price_min&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/81_refunds_deals.sql on the test database")
  // Made as the seller would (the Add product window sends the same columns); viewed as a visitor (store logins can't open the marketplace)
  const name = `E2E interest ${runId()}`
  const seller = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`))[0].seller_id
  const [p] = await db("products", { method: "POST", body: JSON.stringify({
    seller_id: seller, name, category: "Merch & Souvenirs", price: 0, stock: 0, badge: "Interest Check", status: "approved",
    image_url: "/placeholder.jpg", images: ["/placeholder.jpg"], sell_until: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    est_price_min: 120, est_price_max: 180, est_price_note: "Estimate only. Depends on the supplier.",
  }) })
  try {
    await page.goto("/marketplace/interest-checks")
    const card = page.getByRole("listitem").filter({ hasText: name })
    await expect(card.getByText("Est. ₱120 – ₱180")).toBeVisible({ timeout: 20_000 })
    await page.goto(`/marketplace/product/${p.id}`)
    await expect(page.getByText("Est. ₱120 – ₱180")).toBeVisible()
    await page.getByRole("button", { name: "About this estimated price" }).click()
    await expect(page.getByRole("tooltip")).toContainText(/depends on the supplier/i)
    await expect(page.getByRole("button", { name: /add to cart|buy now/i })).toHaveCount(0)
  } finally {
    await db(`products?id=eq.${p.id}`, { method: "DELETE" }).catch(() => {})
  }
})
