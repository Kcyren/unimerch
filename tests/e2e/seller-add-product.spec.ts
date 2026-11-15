import { expect, test } from "@playwright/test"
import { runId, signIn, testPhoto } from "./helpers"

// A seller walks the 4 Add Product steps and publishes a simple product (sent to BAO for review).
test("seller adds a product with the guided steps", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/products")
  await page.getByRole("button", { name: /add product/i }).click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  const name = `Test shirt ${runId()}`

  // 1. Photos & basics
  await dialog.locator("input[type=file]").first().setInputFiles(testPhoto())
  await dialog.locator("#p-name").fill(name)
  await dialog.locator("#p-category").click()
  await page.getByRole("option", { name: "Merch & Souvenirs" }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()

  // 2. Type & timing (Available now is the default)
  await expect(dialog.getByText(/how will buyers get it/i)).toBeVisible()
  await dialog.getByRole("button", { name: /^next/i }).click()

  // 3. Options & prices: one kind, price and stock
  await dialog.getByRole("radio", { name: /no, just one kind/i }).click()
  await dialog.locator("#p-price").fill("150")
  await dialog.locator("#p-stock").fill("20")
  await dialog.getByRole("button", { name: /^next/i }).click()

  // 4. Review and publish
  await expect(dialog.getByText(/before you publish/i)).toBeVisible()
  await dialog.getByRole("button", { name: /^publish/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  await expect(page.getByText(name)).toBeVisible()
})

test("Next stops on a missing field and says what's missing", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/products")
  await page.getByRole("button", { name: /add product/i }).click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  await dialog.getByRole("button", { name: /^next/i }).click()
  await expect(dialog.getByRole("alert")).toContainText(/photo/i)
})
