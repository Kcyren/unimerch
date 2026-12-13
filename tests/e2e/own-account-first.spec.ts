import { expect, test } from "@playwright/test"
import { needs, runId } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

// A Gmail account that also works on a store dashboard lands on its own buyer account first;
// its dashboard is under "My work". (Created straight in the TEST database: no email is sent.)
test("a Gmail account with a store job opens its buyer account first", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The menu checked here is the desktop sidebar")
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_PRODUCT_ID")
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const h = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }
  const email = `unimerch.${runId()}@gmail.com`, password = `Own-${runId()}-pw`
  const user = await (await safeFetch(`${url}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({
    email, password, email_confirm: true, user_metadata: { full_name: "Paolo Miguel Ramos", affiliation: "student", terms_version: "2026-11", terms_accepted_at: new Date().toISOString() },
  }) })).json() as { id: string }
  try {
    // Member of the test seller's dashboard
    const [product] = await (await safeFetch(`${url}/rest/v1/products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`, { headers: h })).json()
    const [dash] = await (await safeFetch(`${url}/rest/v1/dashboards?store_id=eq.${product.seller_id}&select=id,name`, { headers: h })).json()
    const added = await safeFetch(`${url}/rest/v1/dashboard_members`, { method: "POST", headers: h, body: JSON.stringify({ dashboard_id: dash.id, user_id: user.id, is_main: false, permissions: ["orders"] }) })
    expect(added.status).toBeLessThan(300)

    await page.goto("/auth/login")
    await page.locator("#email").fill(email)
    await page.locator("#password").fill(password)
    await page.locator("form button[type=submit]").first().click()
    const later = page.getByRole("button", { name: /maybe later/i })
    await later.waitFor({ timeout: 30_000 }).then(() => later.click()).catch(() => {})
    if (await page.waitForURL(/accept-terms/, { timeout: 5_000 }).then(() => true, () => false)) {
      await page.locator("input[type=checkbox]").check()
      await page.getByRole("button", { name: /agree and continue/i }).click()
    }
    // Their own account first...
    await page.waitForURL(/\/marketplace/, { timeout: 30_000 })
    // ...and their job one tap away
    await expect(page.getByText("My work", { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  } finally {
    await safeFetch(`${url}/rest/v1/dashboard_members?user_id=eq.${user.id}`, { method: "DELETE", headers: h })
    await safeFetch(`${url}/auth/v1/admin/users/${user.id}`, { method: "DELETE", headers: h })
  }
})

// A store login (made by the admin to run a store) can never be a buyer, even with a Gmail address
test("a store login stays on its dashboard and can't open the marketplace", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough")
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_PRODUCT_ID")
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const h = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }
  const email = `store.login.${runId()}@gmail.com`, password = `Store-${runId()}-pw`
  const user = await (await safeFetch(`${url}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({
    email, password, email_confirm: true, app_metadata: { store_login: true },
    user_metadata: { full_name: "Store Login Account", affiliation: "external", terms_version: "2026-11", terms_accepted_at: new Date().toISOString() },
  }) })).json() as { id: string }
  try {
    const [product] = await (await safeFetch(`${url}/rest/v1/products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`, { headers: h })).json()
    const [dash] = await (await safeFetch(`${url}/rest/v1/dashboards?store_id=eq.${product.seller_id}&select=id`, { headers: h })).json()
    await safeFetch(`${url}/rest/v1/dashboard_members`, { method: "POST", headers: h, body: JSON.stringify({ dashboard_id: dash.id, user_id: user.id, is_main: false, permissions: ["orders"] }) })

    await page.goto("/auth/login")
    await page.locator("#email").fill(email)
    await page.locator("#password").fill(password)
    await page.locator("form button[type=submit]").first().click()
    const later = page.getByRole("button", { name: /maybe later/i })
    await later.waitFor({ timeout: 30_000 }).then(() => later.click()).catch(() => {})
    if (await page.waitForURL(/accept-terms/, { timeout: 5_000 }).then(() => true, () => false)) {
      await page.locator("input[type=checkbox]").check()
      await page.getByRole("button", { name: /agree and continue/i }).click()
    }
    await page.waitForURL(/\/seller/, { timeout: 30_000 })
    await expect(page.getByText("My buyer account")).toHaveCount(0)
    // Trying the marketplace sends it back to the dashboard
    await page.goto("/marketplace")
    await page.waitForURL(/\/seller/, { timeout: 30_000 })
  } finally {
    await safeFetch(`${url}/rest/v1/dashboard_members?user_id=eq.${user.id}`, { method: "DELETE", headers: h })
    await safeFetch(`${url}/auth/v1/admin/users/${user.id}`, { method: "DELETE", headers: h })
  }
})
