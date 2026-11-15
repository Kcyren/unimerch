import { expect, test, type Page } from "@playwright/test"

/**
 * Shared steps for the click-through tests. Accounts and data come from .env.test (docs/TESTING.md):
 *   TEST_BUYER_EMAIL / TEST_BUYER_PASSWORD     a verified student buyer
 *   TEST_SELLER_EMAIL / TEST_SELLER_PASSWORD   Main Admin of a test seller org
 *   TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD     Verification Admin
 *   TEST_PRODUCT_ID                            a live "Available" product of that seller, plenty of stock, no sizes
 */
export function needs(...names: string[]) {
  const missing = names.filter((n) => !process.env[n])
  test.skip(missing.length > 0, `Set ${missing.join(", ")} in .env.test (see docs/TESTING.md)`)
}

export async function signIn(page: Page, who: "BUYER" | "SELLER" | "ADMIN") {
  needs(`TEST_${who}_EMAIL`, `TEST_${who}_PASSWORD`)
  await page.goto("/auth/login")
  await page.locator("#email").fill(process.env[`TEST_${who}_EMAIL`]!)
  await page.locator("#password").fill(process.env[`TEST_${who}_PASSWORD`]!)
  await page.locator("form button[type=submit]").first().click()
  // After signing in, the app offers to remember this login on the device: decline it
  const later = page.getByRole("button", { name: /maybe later/i })
  await Promise.race([
    later.waitFor({ state: "visible", timeout: 30_000 }).then(() => later.click()),
    page.waitForURL((url) => !url.pathname.startsWith("/auth/login"), { timeout: 30_000 }),
  ]).catch(() => {})
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/login"), { timeout: 30_000 })
  // A fresh test account may be asked to accept the terms once
  if (page.url().includes("/auth/accept-terms")) {
    await page.locator("input[type=checkbox]").check()
    await page.getByRole("button", { name: /accept|agree|continue/i }).first().click()
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/accept-terms"))
  }
  await expect(page).not.toHaveURL(/\/auth\//)
}

/** A tiny PNG made on the fly, for upload fields */
export function testPhoto(name = "test-photo.png") {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP8z8DAwMDAxAAGABMVAQ0vX0ZwAAAAAElFTkSuQmCC",
    "base64",
  )
  return { name, mimeType: "image/png", buffer: png }
}

/** Unique per run, so repeated runs never clash */
export const runId = () => `e2e-${Date.now().toString(36)}`
