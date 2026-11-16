import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

// The Verification Admin sees every account, including buyers who aren't on any dashboard (scripts/65)
test("admin's Users & Accounts lists buyers and new sign-ups", async ({ page }) => {
  await signIn(page, "ADMIN")
  await page.goto("/admin/users")
  await expect(page.getByRole("heading", { name: "Users & Accounts" })).toBeVisible()
  // The test buyer and guest have no dashboard: they must still be listed
  await expect(page.getByText("Maria Clara Santos").first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText("Rosa Mae Fernandez").first()).toBeVisible()
  // Search finds them too
  await page.getByPlaceholder(/search by name/i).fill("Rosa Mae")
  await page.getByPlaceholder(/search by name/i).press("Enter")
  await expect(page.getByText("Rosa Mae Fernandez").first()).toBeVisible({ timeout: 15_000 })
})
