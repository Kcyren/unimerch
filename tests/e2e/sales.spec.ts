import { expect, test } from "@playwright/test"
import { confirmPopup, needs, runId, signIn } from "./helpers"

// A seller starts a 10% sale on the test product; a buyer sees the sale price; the seller ends it.
test("a store sale shows to buyers and can be ended", async ({ browser }) => {
  needs("TEST_PRODUCT_ID")
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  await seller.goto("/seller/sales")
  await seller.getByRole("button", { name: /new sale/i }).click()
  const saleName = `Test sale ${runId()}`
  await seller.locator("#sale-name").fill(saleName)
  await seller.locator("#sale-pct").fill("10")
  // Pick the test product (search narrows the list to one)
  const productName = await (async () => {
    const page = await browser.newPage()
    await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
    const h = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? ""
    await page.close()
    return h
  })()
  await seller.getByPlaceholder("Search products").fill(productName)
  await seller.getByRole("checkbox").first().check()
  await seller.getByRole("button", { name: /start sale/i }).click()
  await expect(seller.getByText(saleName)).toBeVisible()

  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  await buyer.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
  await expect(buyer.getByText(saleName).first()).toBeVisible()
  await expect(buyer.getByText(/10% off/i).first()).toBeVisible()

  // End it so the next run starts clean
  await seller.getByRole("button", { name: /end now/i }).first().click()
  await confirmPopup(seller)
  await expect(seller.getByText(/ended/i).first()).toBeVisible()
})
