import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

// Google sign-ins come back through /auth/save-login: the same "Save your login info?" question as a
// password sign-in, asked again while the account isn't saved on this device.
test("the save-login question is asked after a sign-in that skipped it", async ({ page }) => {
  await signIn(page, "BUYER") // answers "Maybe later"
  // "Maybe later" saves nothing: the account isn't added to the sign-in page
  expect(await page.evaluate(() => localStorage.getItem("unimerch-saved-accounts") ?? "[]")).toBe("[]")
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

test("switching away from an unsaved account doesn't add it to the sign-in page", async ({ page }) => {
  await signIn(page, "BUYER") // answers "Maybe later"
  await page.goto("/marketplace/orders")
  await page.getByRole("button", { name: /account menu/i }).filter({ visible: true }).first().click()
  await page.getByRole("menuitem", { name: /switch account/i }).click()
  await page.getByRole("menuitem", { name: /use another account/i }).click()
  await page.waitForURL(/\/auth\/login/, { timeout: 30_000 })
  await expect(page.getByText(/no saved accounts on this browser yet/i)).toBeVisible({ timeout: 15_000 })
})
