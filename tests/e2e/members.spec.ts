import { expect, test } from "@playwright/test"
import { confirmPopup, needs, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/** Service-key access to the TEST database, only to put the members back afterwards */
async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}

// Every member button says whether it worked, and "Make Main Admin" hands over in one step
// (it used to fail on row-level security and leave the dashboard with no Main Admin).
test("main admin adds, edits, hands over and gets back a dashboard", async ({ browser }) => {
  needs("TEST_SELLER_EMAIL", "TEST_BUYER_EMAIL", "SUPABASE_SERVICE_ROLE_KEY")
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  await seller.goto("/seller/members")
  const dashboardId = await seller.locator("input[name=dashboard_id]").first().inputValue()
  const before = await db(`dashboard_members?dashboard_id=eq.${dashboardId}&select=user_id,is_main,permissions`) as { user_id: string; is_main: boolean; permissions: string[] }[]
  const main = before.find((m) => m.is_main)!
  const buyerEmail = process.env.TEST_BUYER_EMAIL!
  try {
    // Leftover from an earlier failed run
    const card = () => seller.locator("div.rounded-2xl").filter({ hasText: buyerEmail })
    if (await card().count()) {
      await card().getByRole("button", { name: "Remove" }).click()
      await confirmPopup(seller)
      await expect(card()).toHaveCount(0)
    }

    // Add: a pop-up says it worked, and the form clears
    const add = seller.locator("form").filter({ hasText: "Add a member" })
    await add.getByPlaceholder("member@sorsu.edu.ph").fill(buyerEmail)
    await add.getByRole("checkbox").first().check()
    await add.getByRole("button", { name: "Add member" }).click()
    await expect(seller.getByText("Member added. They were notified.")).toBeVisible({ timeout: 15_000 })
    await expect(add.getByPlaceholder("member@sorsu.edu.ph")).toHaveValue("")
    await expect(card()).toBeVisible()

    // Save permissions
    await card().getByRole("checkbox").nth(1).check()
    await card().getByRole("button", { name: "Save permissions" }).click()
    await expect(seller.getByText("Permissions saved.")).toBeVisible({ timeout: 15_000 })

    // Hand over: asks first, then works in one step
    await card().getByRole("button", { name: "Make Main Admin" }).click()
    await confirmPopup(seller)
    await expect(seller.getByText(/is now the Main Admin\./)).toBeVisible({ timeout: 15_000 })
    await expect(seller.getByRole("alert").filter({ hasText: /row-level security/ })).toHaveCount(0)
    const after = await db(`dashboard_members?dashboard_id=eq.${dashboardId}&select=user_id,is_main,permissions`) as typeof before
    expect(after.filter((m) => m.is_main)).toHaveLength(1)
    const oldMain = after.find((m) => m.user_id === main.user_id)!
    expect(oldMain.is_main).toBe(false)
    expect(oldMain.permissions.length, "the old Main Admin keeps every page").toBeGreaterThan(0)

    // The new Main Admin hands it back the same way
    const buyer = await browser.newPage()
    await signIn(buyer, "BUYER")
    await buyer.goto(`/dashboards/switch?id=${dashboardId}`)
    await buyer.goto("/seller/members")
    const back = buyer.locator("div.rounded-2xl").filter({ hasText: process.env.TEST_SELLER_EMAIL! })
    await back.getByRole("button", { name: "Make Main Admin" }).click()
    await confirmPopup(buyer)
    await expect(buyer.getByText(/is now the Main Admin\./)).toBeVisible({ timeout: 15_000 })

    // Remove (after handing over, the seller was moved off the Members page: open it again)
    await seller.goto("/seller/members")
    await card().getByRole("button", { name: "Remove" }).click()
    await confirmPopup(seller)
    await expect(seller.getByText("Member removed.")).toBeVisible({ timeout: 15_000 })
    await expect(card()).toHaveCount(0)
  } finally {
    // Put the dashboard's members back exactly as they were
    const now = await db(`dashboard_members?dashboard_id=eq.${dashboardId}&select=user_id`) as { user_id: string }[]
    const keep = new Set(before.map((m) => m.user_id))
    for (const m of now) if (!keep.has(m.user_id)) await db(`dashboard_members?dashboard_id=eq.${dashboardId}&user_id=eq.${m.user_id}`, { method: "DELETE" })
    await db(`dashboard_members?dashboard_id=eq.${dashboardId}&is_main=eq.true`, { method: "PATCH", body: JSON.stringify({ is_main: false }) })
    for (const m of before) await db(`dashboard_members?dashboard_id=eq.${dashboardId}&user_id=eq.${m.user_id}`, { method: "PATCH", body: JSON.stringify({ is_main: m.is_main, permissions: m.permissions }) })
  }
})
