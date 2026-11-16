import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

// The Verification Admin can fix a branch's name and the store name buyers see (then it's put back).
test("admin edits a Supply Office branch's names", async ({ page }) => {
  await signIn(page, "ADMIN")
  await page.goto("/admin/branches")
  const edit = page.getByRole("button", { name: /^edit /i }).first()
  await expect(edit).toBeVisible({ timeout: 15_000 })
  await edit.click()
  const dialog = page.getByRole("dialog", { name: "Edit details" })
  const nameField = dialog.getByLabel("Dashboard name")
  const storeField = dialog.getByLabel("Store name buyers see")
  const oldName = await nameField.inputValue()
  const oldStore = await storeField.inputValue()

  await nameField.fill(`${oldName} (edited)`)
  await storeField.fill(`${oldStore || "SorSU Supply Office"} (edited)`)
  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })
  await expect(page.getByText(`${oldName} (edited)`).first()).toBeVisible({ timeout: 15_000 })

  // Put it back
  await page.getByRole("button", { name: `Edit ${oldName} (edited)` }).click()
  await dialog.getByLabel("Dashboard name").fill(oldName)
  await dialog.getByLabel("Store name buyers see").fill(oldStore || "SorSU Supply Office – Bulan Campus")
  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })
  await expect(page.getByText(oldName, { exact: true }).first()).toBeVisible()
})

// Names that are too short are refused with a clear message
test("admin edit refuses an empty name", async ({ page }) => {
  await signIn(page, "ADMIN")
  await page.goto("/admin/dashboards")
  await page.getByRole("button", { name: /^edit /i }).first().click()
  const dialog = page.getByRole("dialog", { name: "Edit details" })
  await dialog.getByLabel("Dashboard name").fill("ab")
  await dialog.getByRole("button", { name: "Save" }).click()
  // The browser's own check (3+ characters) stops it before saving
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toBeHidden()
})
