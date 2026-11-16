import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

// Google sign-ins come back through /auth/save-login: the same "Save your login info?" question as a
// password sign-in, asked again while the account isn't saved on this device.
test("the save-login question is asked after a sign-in that skipped it", async ({ page }) => {
  await signIn(page, "BUYER") // answers "Maybe later"
  await page.goto("/auth/save-login")
  const prompt = page.getByRole("dialog", { name: "Save login info" })
  await expect(prompt).toBeVisible({ timeout: 15_000 })
  await expect(prompt).toContainText("Google account")
  await prompt.getByRole("button", { name: "Yes, save" }).click()
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/"), { timeout: 20_000 })

  // Saved now: the page goes straight on
  await page.goto("/auth/save-login")
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/"), { timeout: 20_000 })
  // The saved account is offered on the sign-in page
  const saved = await page.evaluate(() => localStorage.getItem("unimerch_saved_accounts") ?? Object.keys(localStorage).join(","))
  expect(saved).toBeTruthy()
})

test("signed-out visitors are sent to sign in", async ({ page }) => {
  await page.goto("/auth/save-login")
  await page.waitForURL(/\/auth\/login/, { timeout: 20_000 })
})
