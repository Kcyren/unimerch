import { expect, test, type Page } from "@playwright/test"
import { signIn } from "./helpers"

/**
 * Dark mode and changing accounts: the page being left never flashes white. Switching accounts keeps
 * the current mode; signing out starts the next session in light mode.
 */
test.setTimeout(2 * 60_000)

async function goDark(page: Page) {
  await page.evaluate(() => {
    localStorage.setItem("theme", "dark")
    document.documentElement.classList.add("dark")
    document.documentElement.classList.remove("light")
  })
}

/** Records whether this page turned light before it was left */
async function watchForLight(page: Page) {
  const seen = { light: false }
  await page.exposeFunction("__themeWentLight", () => { seen.light = true })
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (!document.documentElement.classList.contains("dark")) (window as unknown as { __themeWentLight: () => void }).__themeWentLight()
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  })
  return seen
}

async function openAccountMenu(page: Page) {
  await page.getByRole("button", { name: /account menu/i }).filter({ visible: true }).first().click()
}

test("switching accounts in dark mode stays dark, with no white flash", async ({ page }) => {
  await signIn(page, "BUYER")
  await page.goto("/marketplace/orders")
  await goDark(page)
  const seen = await watchForLight(page)

  await openAccountMenu(page)
  await page.getByRole("menuitem", { name: /switch account/i }).click()
  await page.getByRole("menuitem", { name: /use another account/i }).click()
  await page.waitForURL(/\/auth\/login/, { timeout: 30_000, waitUntil: "commit" })

  expect(seen.light, "the page went white before switching").toBe(false)
  await expect(page.locator("html")).toHaveClass(/\bdark\b/)
})

test("signing out in dark mode: no white flash, the login page starts light", async ({ page }) => {
  await signIn(page, "BUYER")
  await page.goto("/marketplace/orders")
  await goDark(page)
  const seen = await watchForLight(page)

  await openAccountMenu(page)
  await page.getByRole("menuitem", { name: /sign out/i }).click()
  await page.waitForURL(/\/auth\/login/, { timeout: 30_000, waitUntil: "commit" })

  expect(seen.light, "the page went white before signing out").toBe(false)
  await expect(page.locator("html")).toHaveClass(/\blight\b/)
})
