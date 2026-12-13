import { expect, test } from "@playwright/test"
import { needs, signIn } from "./helpers"
import { must } from "../support/safe.cjs"

// Removing a cart item happens at once (no "Are you sure?"), with a short "Undo" that brings it back.
test("removing from the cart is instant and can be undone", async ({ page }) => {
  needs("TEST_PRODUCT_ID")
  await signIn(page, "BUYER")
  await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
  const name = must(await page.getByRole("heading", { level: 1 }).textContent()).trim()
  await page.getByRole("button", { name: /add to cart/i }).filter({ visible: true }).first().click()
  await expect(page.getByRole("button", { name: /added .* to cart/i }).filter({ visible: true }).first()).toBeVisible()

  await page.goto("/marketplace/cart")
  const remove = page.getByRole("button", { name: `Remove ${name}` })
  await expect(remove).toBeVisible()
  await remove.click()
  // No pop-up; the item is gone right away and the message offers Undo
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(remove).toHaveCount(0)
  const note = page.getByRole("status").filter({ hasText: "Removed from cart" })
  await expect(note).toBeVisible()
  await note.getByRole("button", { name: "Undo" }).click()
  await expect(remove).toBeVisible()

  // Leave the cart as it was
  await remove.click()
  await expect(remove).toHaveCount(0)
})
