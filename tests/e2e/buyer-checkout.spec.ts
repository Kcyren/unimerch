import { expect, test } from "@playwright/test"
import { needs, signIn } from "./helpers"

// A buyer adds a product to the cart and places a walk-in (cash) order.
test("buyer places a walk-in order", async ({ page }) => {
  needs("TEST_PRODUCT_ID")
  await signIn(page, "BUYER")

  await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
  await page.getByRole("button", { name: /buy now/i }).click()
  await expect(page).toHaveURL(/\/marketplace\/checkout/)

  await page.getByText("Cash (Walk-in)").first().click()
  await page.getByRole("button", { name: /^place order/i }).filter({ visible: true }).first().click()

  // Success: the order confirmation page (the server priced it; the database checked the price)
  await expect(page).toHaveURL(/order-success|\/marketplace\/orders/, { timeout: 30_000 })
})
