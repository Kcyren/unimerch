import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

// Sidebars start with Dashboard, list pages by importance, and end with My Account.
test("seller sidebar order", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller")
  const nav = page.locator("aside nav a, nav a").filter({ hasText: /\w/ })
  const labels = (await nav.allTextContents()).map((t) => t.replace(/\d+\+?$/, "").trim())
  expect(labels.indexOf("Dashboard")).toBeLessThan(labels.indexOf("Orders"))
  expect(labels.indexOf("Orders")).toBeLessThan(labels.indexOf("Products"))
  expect(labels.indexOf("Products")).toBeLessThan(labels.indexOf("Storefront"))
})

test("admin dashboard opens with the verification queue in the menu", async ({ page }) => {
  await signIn(page, "ADMIN")
  await page.goto("/admin")
  await expect(page.getByRole("link", { name: /verification queue/i }).first()).toBeVisible()
})
