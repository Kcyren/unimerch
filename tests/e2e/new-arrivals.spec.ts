import { expect, test } from "@playwright/test"
import { db, needs, runId } from "./helpers"
import { noop } from "../support/safe.cjs"

/**
 * A product just listed shows in "New arrivals" with a "New" tag, and a pre-order without stock
 * (pre-orders have none until they're made) is in the home grid and its category too.
 */
test("a new pre-order without stock is in New arrivals (tagged New), the home grid and its category", async ({ page }, info) => {
  test.setTimeout(150_000)
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const [dash] = await db("dashboards?module=eq.supply_office&select=store_id&limit=1")
  const name = `New tote ${runId()}`
  const [product] = await db("products", { method: "POST", body: JSON.stringify({
    name, seller_id: dash.store_id, category: "Merch & Souvenirs", price: 250, stock: 0, status: "approved", badge: "Pre-Order",
    sell_until: new Date(Date.now() + 14 * 86_400_000).toISOString(), payment_modes: ["walk_in"],
  }) })
  try {
    await page.goto("/marketplace")
    const strip = page.getByRole("region", { name: "New arrivals" })
    await expect(strip.getByRole("heading", { name: "New arrivals" })).toBeVisible({ timeout: 30_000 })
    const card = strip.locator(`a[href="/marketplace/product/${product.id}"]`).first()
    await expect(card).toBeVisible()
    await expect(card.getByText("New", { exact: true })).toBeVisible()
    await strip.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath("new-arrivals.png") })

    // The home grid and the category list it although it has no stock (a pre-order)
    await expect(page.locator(`a[href="/marketplace/product/${product.id}"]`).nth(1)).toBeAttached()
    await page.goto("/marketplace/categories/merchandise")
    await expect(page.locator(`a[href="/marketplace/product/${product.id}"]`).first()).toBeVisible({ timeout: 30_000 })
  } finally {
    await db(`products?id=eq.${product.id}`, { method: "DELETE" }).catch(noop)
  }
})
