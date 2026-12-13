import { expect, test } from "@playwright/test"
import { needs, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/** Service-key access to the TEST database, only to read and put back the original names */
async function db(path: string, init: RequestInit = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  return res.json()
}

// The Verification Admin can fix a branch's name and the store name buyers see.
test("admin edits a Supply Office branch's names", async ({ page }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const [branch] = await db("dashboards?module=eq.cashier&select=id,name,store_id&order=created_at&limit=1")
  const [store] = await db(`seller_profiles?id=eq.${branch.store_id}&select=org_name`)
  try {
    await signIn(page, "ADMIN")
    await page.goto("/admin/branches")
    await page.getByRole("button", { name: `Edit ${branch.name}`, exact: true }).click()
    const dialog = page.getByRole("dialog", { name: "Edit details" })
    await expect(dialog.getByLabel("Dashboard name", { exact: true })).toHaveValue(branch.name)
    await dialog.getByLabel("Dashboard name", { exact: true }).fill(`${branch.name} (edited)`)
    await dialog.getByLabel("Store name buyers see", { exact: true }).fill(`${store.org_name} (edited)`)
    await dialog.getByRole("button", { name: "Save" }).click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })
    await expect(page.getByText(`${branch.name} (edited)`, { exact: true }).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(`Store: ${store.org_name} (edited)`).first()).toBeVisible()
    // Exactly what was typed was saved
    const [saved] = await db(`dashboards?id=eq.${branch.id}&select=name`)
    expect(saved.name).toBe(`${branch.name} (edited)`)
  } finally {
    // Put the original names back
    await db(`dashboards?id=eq.${branch.id}`, { method: "PATCH", body: JSON.stringify({ name: branch.name }) })
    await db(`seller_profiles?id=eq.${branch.store_id}`, { method: "PATCH", body: JSON.stringify({ org_name: store.org_name }) })
  }
})

// Names that are too short are refused
test("admin edit refuses a too-short name", async ({ page }) => {
  await signIn(page, "ADMIN")
  await page.goto("/admin/dashboards")
  await page.getByRole("button", { name: /^edit /i }).first().click()
  const dialog = page.getByRole("dialog", { name: "Edit details" })
  await dialog.getByLabel("Dashboard name", { exact: true }).fill("ab")
  await dialog.getByRole("button", { name: "Save" }).click()
  // The browser's own check (3+ characters) stops it before saving
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toBeHidden()
})
