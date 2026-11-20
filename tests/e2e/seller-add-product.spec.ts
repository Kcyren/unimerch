import { expect, test } from "@playwright/test"
import { runId, signIn, testPhoto } from "./helpers"

// An organization walks the 4 Add Product steps and publishes a simple product (no logo). Campus
// organization products always wait for BAO (scripts/91), so it isn't on the marketplace yet.
test("seller adds a product with the guided steps; an organization's product waits for BAO", async ({ page, browser }) => {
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
  await expect(dialog.getByText(/sends it to BAO first/i)).toBeVisible()
  await dialog.getByRole("button", { name: /^publish/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  await expect(page.getByText(/sent to BAO for review/i).first()).toBeVisible()
  await expect(page.getByText(name)).toBeVisible()
  // Not on the marketplace until BAO approves (a store login is sent to its dashboard, so ask as a visitor)
  const visitor = await browser.newPage()
  await visitor.goto(`/marketplace/search?q=${encodeURIComponent(name)}`)
  await expect(visitor.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15_000 })
  await expect(visitor.locator("a[href^=\"/marketplace/product/\"]", { hasText: name })).toHaveCount(0)
})

// With the official logo too, it waits for BAO
test("a product with the official logo is sent to BAO for review", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/products")
  await page.getByRole("button", { name: /add product/i }).click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  const name = `Logo shirt ${runId()}`
  await dialog.locator("input[type=file]").first().setInputFiles(testPhoto())
  await dialog.locator("#p-name").fill(name)
  await dialog.locator("#p-category").click()
  await page.getByRole("option", { name: "Merch & Souvenirs" }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("radio", { name: /no, just one kind/i }).click()
  await dialog.locator("#p-price").fill("150")
  await dialog.locator("#p-stock").fill("20")
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("checkbox", { name: /uses the official university logo/i }).check()
  await expect(dialog.getByText(/sends it to BAO first/i)).toBeVisible()
  await dialog.getByRole("button", { name: /^publish/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  await expect(page.getByText(/sent to BAO for review/i).first()).toBeVisible()
  await page.goto(`/seller/products?tab=pending&q=${encodeURIComponent(name)}`)
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 })
})

test("Next stops on a missing field and says what's missing", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/products")
  await page.getByRole("button", { name: /add product/i }).click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  await dialog.getByRole("button", { name: /^next/i }).click()
  await expect(dialog.getByRole("alert")).toContainText(/photo/i)
})
