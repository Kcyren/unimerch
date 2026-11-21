import { expect, test } from "@playwright/test"
import { confirmPopup, needs, runId, signIn, testPhoto } from "./helpers"

// A draft can be saved, edited freely, and deleted.
test("seller saves a draft, edits it, then deletes it", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/products")
  await page.getByRole("button", { name: /add product/i }).click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  const name = `Draft cap ${runId()}`
  await dialog.locator("input[type=file]").first().setInputFiles(testPhoto())
  await dialog.locator("#p-name").fill(name)
  await dialog.locator("#p-category").click()
  await page.getByRole("option", { name: "Accessories", exact: true }).click()
  await dialog.getByRole("button", { name: /save draft/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  await expect(page.getByText(name)).toBeVisible()

  // Edit: rename it
  const renamed = `${name} v2`
  const card = page.locator("div").filter({ hasText: name }).filter({ has: page.getByRole("button", { name: /edit/i }) }).last()
  await card.getByRole("button", { name: /edit/i }).first().click()
  const nameField = page.locator('input[id^="name-"]').first()
  await nameField.fill(renamed)
  await page.getByRole("button", { name: /save changes/i }).click()
  await expect(page.getByText(renamed)).toBeVisible({ timeout: 15_000 })

  // Delete it
  const draft = page.locator("div").filter({ hasText: renamed }).filter({ has: page.getByRole("button", { name: /^delete$/i }) }).last()
  await draft.getByRole("button", { name: /^delete$/i }).click()
  await confirmPopup(page)
  await expect(page.getByText(renamed)).toHaveCount(0, { timeout: 15_000 })
})

// Updating stock from Inventory.
test("seller adds stock in Inventory", async ({ page }) => {
  needs("TEST_PRODUCT_ID")
  await signIn(page, "SELLER")
  await page.goto("/seller/inventory")
  // Earlier runs add products, so find it with the search box first
  await page.getByPlaceholder(/search products/i).fill("Test Shirt for Click-Through Tests")
  await page.getByPlaceholder(/search products/i).press("Enter")
  // The search leaves just this product, so its Update stock button is the only one
  await expect(page.getByText("Total stock for this product")).toHaveCount(1)
  await page.getByRole("button", { name: /update stock/i }).first().click()
  await page.getByPlaceholder(/e\.g\. 20/i).fill("5")
  await page.getByRole("button", { name: /^save$/i }).click()
  await expect(page.getByRole("status").filter({ hasText: /saved/i }).first()).toBeVisible({ timeout: 15_000 })
})

// Updating the account name (My Account), then putting it back.
test("dashboard account name can be changed", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/account")
  await page.getByRole("button", { name: /edit name/i }).click()
  // A new name every run, so a run cut off halfway doesn't leave "nothing changed" for the next
  const temp = `Juan Miguel Reyes ${runId().slice(-4)}`
  await page.locator("#new-name").fill(temp)
  await page.getByRole("button", { name: /save name/i }).click()
  await expect(page.getByText(`Your name is now ${temp}.`)).toBeVisible()
  await page.getByRole("button", { name: /edit name/i }).click()
  await page.locator("#new-name").fill("Juan Miguel Reyes")
  await page.getByRole("button", { name: /save name/i }).click()
  await expect(page.getByText("Your name is now Juan Miguel Reyes.")).toBeVisible()
})

// Busy / closed times: add one, then remove it.
test("seller adds and removes a busy time", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/orders")
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  await page.locator("#busy_start").fill(tomorrow)
  const note = `Test closure ${runId()}`
  await page.locator("#busy_note").fill(note)
  await page.getByRole("button", { name: /^add$/i }).click()
  const chip = page.getByRole("listitem").filter({ hasText: note })
  await expect(chip).toBeVisible()
  await chip.getByRole("button", { name: /remove busy time/i }).click()
  await confirmPopup(page)
  await expect(chip).toHaveCount(0)
})
