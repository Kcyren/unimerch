import { expect, test } from "@playwright/test"

// No login needed: the marketplace, search and a product page load, and dashboards ask to sign in.
test("marketplace, search and product pages load for visitors", async ({ page }) => {
  await page.goto("/marketplace")
  await expect(page.locator("main")).toBeVisible()
  await page.goto("/marketplace/search?q=shirt")
  await expect(page.locator("main")).toBeVisible()

  await page.goto("/marketplace")
  const product = page.locator('a[href^="/marketplace/product/"]').first()
  if (await product.count()) {
    await product.click()
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  }
})

test("dashboards send visitors to sign in", async ({ page }) => {
  for (const path of ["/seller", "/admin", "/bao", "/supply-office"]) {
    await page.goto(path)
    await expect(page).toHaveURL(/\/auth\/login/)
  }
})
